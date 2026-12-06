# Authentication Security Monitoring

**Sentinel** is an authentication application and security telemetry pipeline built with TypeScript, React, Express, and Oracle Database. It records authentication activity, accepts normalized alerts through authenticated webhooks, and streams account-scoped updates to a browser dashboard.

The engineering focus is the path from an authentication decision to a security event, persisted history, external detection, and an actionable alert.

> [!IMPORTANT]
> **Current status: private development deployment.** Authentication, Oracle persistence, webhook ingestion, and the SSE backend have been exercised on ARM64 Linux. An optional Tailscale-only HTTPS deployment has passed browser tests for TLS, origins, proxy trust, secure cookies, and SSE. Datadog and Wazuh remain integration templates, the dashboard is a scaffold, and public ingress is not configured. Durable delivery, deduplication, and incident management remain release blockers.

[Architecture](#architecture) · [Feature map](#feature-map) · [Setup](#setup) · [API](#api-reference) · [Operations](#operations) · [Release checklist](#release-checklist)

## Scope and implementation status

The repository currently monitors its own authentication application. It contains one API process, one Oracle database, a React frontend, and templates for two independent detection engines. External-application ingestion and tenant isolation are not implemented.

| Area | Implemented behavior | Current boundary |
| --- | --- | --- |
| Authentication | Registration, login, logout, bcrypt hashing, signed cookies, persisted sessions | No MFA, email verification, password recovery, or administrator provisioning workflow |
| Abuse controls | Per-IP authentication rate limit; transactional account lockouts | Rate-limit state is process-local; thresholds are defined in source |
| Security events | Structured JSON, shared event IDs, Oracle history, metadata sanitization | Persistence is best effort; no durable buffer, retry, or replay |
| Alert ingestion | Separate provider credentials, validation, severity normalization, Oracle persistence | Repeated deliveries create separate alerts |
| Authorization | Current role loaded from Oracle; regular-user history scoped by email | Single application; no application or tenant access model |
| Live delivery | Authenticated SSE, account filtering, logout disconnection, session rechecks | In-memory fan-out; no replay cursor or cross-process broker |
| Frontend | Sign-in/registration, recent events and alerts, 24-hour counters, notifications | Buildable scaffold; not started by default Compose configuration |
| Detection | Datadog payload template; Wazuh collection, rules, and forwarding script | Agents and detection engines are not deployed or validated end to end |
| Deployment | Restricted containers, private database, loopback API, optional private TLS frontend, probes, rotation | Single host; no public ingress, HA, or automated backups |

## Architecture

### Default deployment topology

The default Compose configuration starts **only the API and Oracle**. The API joins an internal database network and an application bridge. Oracle joins only the internal network and publishes no host port. Container port 3000 is published to host loopback port 3001.

```mermaid
flowchart LR
    Operator["Host operator or SSH tunnel"]
    subgraph Host["Linux ARM64 host — default deployment"]
        Loopback["127.0.0.1:3001"]
        subgraph Application["Application bridge"]
            API["Express API :3000"]
        end
        subgraph Database["Internal database network"]
            Oracle[("Oracle FREEPDB1")]
        end
        Logs[("Security log volume")]
        Data[("Oracle data volume")]
        Rotation["systemd timer / logrotate"]
    end
    Operator --> Loopback --> API
    API -->|"Pooled SQL connections"| Oracle
    API -->|"Structured JSON"| Logs
    Oracle --> Data
    Rotation -->|"Rotate files"| Logs
    Rotation -->|"SIGUSR2: reopen log"| API
```

The API is attached to both networks; its placement above separates responsibilities, not processes. The host and Docker administrator remain trusted. Private networking and a read-only container filesystem do not isolate the application from a compromised host.

The separate web image defaults to Nginx on port 8080 and is not launched by the default stack. The optional [`compose.https.yml`](compose.https.yml) mounts a TLS configuration instead: browser traffic reaches Nginx on the host's Tailscale address at port 10000, then the API through a dedicated bridge. The API trusts only the proxy's fixed address, and Nginx replaces forwarded client headers. Existing Tailscale Serve listeners are not changed.

### Intended monitoring pipeline

**Dashed connections require deployment and validation.** They do not represent an operational detection pipeline.

```mermaid
flowchart LR
    Browser["React browser client"]
    Ingress["HTTPS ingress / reverse proxy"]
    API["Authentication and monitoring API"]
    Events[("Oracle event history")]
    Logs["Structured security logs"]
    DD["Datadog Agent → Datadog"]
    Wazuh["Wazuh Agent → separate manager"]
    Alerts["Authenticated webhook endpoints"]
    Store[("Oracle alerts")]
    Browser -.-> Ingress -.-> API
    API --> Events
    API --> Logs
    Logs -.-> DD -.-> Alerts
    Logs -.-> Wazuh -.-> Alerts
    Alerts --> Store
    Alerts -->|"In-process publish"| API
    API -.->|"SSE through ingress"| Browser
```

An incident/correlation layer is planned between alert persistence and investigation workflows. It does not exist in the current schema or routes. Detection results are indicators for investigation, not proof that an account or source is malicious.

### Authentication flow

The successful-login path illustrates the actual ordering. Registration always creates a regular user; caller-supplied roles are rejected.

```mermaid
sequenceDiagram
    participant C as Client
    participant A as Authentication route
    participant D as Oracle
    participant L as Structured logger
    participant S as Authorized SSE clients
    C->>A: POST /api/auth/login
    A->>A: Rate limit and validate credentials
    A->>D: Look up user
    A->>A: Compare bcrypt hash
    A->>D: Lock user row and evaluate counters and lockout
    D-->>A: Commit authentication decision
    A->>L: Emit sanitized event with UUID
    A->>D: Attempt security_events INSERT
    Note over A,D: Persistence failure is logged without a retry queue
    A-->>S: Publish account-scoped event
    A->>D: Create expiring session
    A-->>C: Account response and HTTP-only session cookie
```

The JWT contains the user ID, session ID, issuer, audience, and expiration. Protected requests verify its signature and load the active session and current user role from Oracle. Logout revokes the session, closes its live streams, and clears the cookie.

Authentication decisions, event persistence, and session creation are separate operations. A successful-login event can exist even if subsequent session creation fails; the event is not a transactionally atomic record of an issued session.

### Alert ingestion flow

```mermaid
sequenceDiagram
    participant P as Detection provider
    participant W as Webhook route
    participant D as Oracle alerts
    participant S as Authorized SSE clients
    P->>W: POST alert with provider-specific secret
    W->>W: Authenticate before parsing JSON
    W->>W: Validate, normalize severity, sanitize title
    W->>D: INSERT alert and selected provider identifiers
    D-->>W: Commit
    W-->>S: Publish alert
    W-->>P: 202 with internal alert ID
    Note over P,D: A repeated delivery creates another row
```

Unknown payload fields are discarded. There is no delivery-signature timestamp, replay window, or provider-delivery uniqueness constraint yet.

### Design decisions and trade-offs

| Decision | Reason | Consequence |
| --- | --- | --- |
| One API process | Keeps deployment manageable on a constrained host | Rate limits and live clients are local; scaling requires shared infrastructure |
| Oracle historical store | Relational persistence for users, sessions, events, and alerts | Availability and latency affect authentication and historical reads |
| JWT plus persisted sessions | Supports revocation and current-role checks | Every protected request depends on the database |
| Row lock around login counters | Serializes concurrent attempts against one account | Contended accounts consume database capacity while waiting |
| SSE for browser delivery | One-way updates over HTTP without a separate WebSocket service | No durable stream, resume cursor, or missed-message replay |
| Independent detection providers | Supports separate collection and detection paths | Normalization exists; cross-provider correlation is pending |
| Separate Wazuh central infrastructure | Avoids assuming Oracle and a full SIEM stack fit on a small host | Requires another machine and a secured return path |
| Pinned images and npm lockfiles | Makes build dependency selection explicit | Ongoing patch review and image scanning remain necessary |

The deployment target is OCI. This repository does not contain an AWS deployment, Terraform, Kubernetes manifests, or managed-cloud service provisioning.

## Feature map

| Responsibility | Source | Behavior to inspect |
| --- | --- | --- |
| HTTP composition | [`index.ts`](api/src/index.ts), [`async-route.ts`](api/src/async-route.ts) | Origin checks, parser ordering, probes, generic errors, shutdown |
| Credential contract | [`credentials.ts`](api/src/credentials.ts) | Strict request shape, normalized email, UTF-8 password limits |
| Registration and login | [`routes/auth.ts`](api/src/routes/auth.ts) | Hashing, rate limit, logging, user/session creation |
| Concurrent lockout accounting | [`login-attempt.ts`](api/src/login-attempt.ts) | Row locking, counters, temporary lockout |
| Session authorization | [`auth.ts`](api/src/auth.ts), [`session-token.ts`](api/src/session-token.ts), [`session-store.ts`](api/src/session-store.ts) | Cookie policy, signatures, current database identity, revocation |
| Event collection | [`security-log.ts`](api/src/security-log.ts), [`sanitization.ts`](api/src/sanitization.ts) | UUIDs, Pino JSON, Oracle inserts, redaction, byte bounds |
| Provider adapters | [`alert-input.ts`](api/src/alert-input.ts), [`routes/webhooks.ts`](api/src/routes/webhooks.ts) | Independent credentials, schemas, normalization, selected metadata |
| Historical monitoring | [`routes/monitor.ts`](api/src/routes/monitor.ts) | Email-based scope, administrator scope, capped histories, aggregates |
| Live publication | [`bus.ts`](api/src/bus.ts) | Subscriber filtering, expiry, logout, periodic rechecks |
| Database access | [`db.ts`](api/src/db.ts), [`api/sql/`](api/sql/) | Bounded pool, bound SQL, transactions, schema scripts |
| Browser views | [`Login.tsx`](web/src/Login.tsx), [`Dashboard.tsx`](web/src/Dashboard.tsx), [`api.ts`](web/src/api.ts) | Forms, activity, alerts, EventSource subscription |
| Deployment | [`compose.api.yml`](compose.api.yml), [`compose.oracle.yml`](compose.oracle.yml), [`deployment/`](deployment/) | Networks, limits, mounted secrets, probes, rotation |

### Frontend preview

![Current sign-in screen with empty email and password fields](docs/images/sign-in.png)

The image shows the current scaffold rendered locally without credentials or account activity. Its Datadog/Wazuh wording describes the integration intent; neither provider is connected. The complete incident investigation dashboard remains planned.

## Data model and event contract

### Persisted entities

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : owns
    USERS {
        VARCHAR2 id PK
        VARCHAR2 email UK
        VARCHAR2 password_hash
        VARCHAR2 role
        NUMBER failed_count
        TIMESTAMP locked_until
        TIMESTAMP created_at
    }
    SESSIONS {
        VARCHAR2 id PK
        VARCHAR2 user_id FK
        TIMESTAMP_TZ created_at
        TIMESTAMP_TZ expires_at
        TIMESTAMP_TZ revoked_at
    }
    SECURITY_EVENTS {
        VARCHAR2 id PK
        VARCHAR2 user_id
        VARCHAR2 email
        VARCHAR2 action
        VARCHAR2 outcome
        VARCHAR2 ip
        VARCHAR2 user_agent
        TIMESTAMP created_at
    }
    ALERTS {
        VARCHAR2 id PK
        VARCHAR2 source
        VARCHAR2 severity
        VARCHAR2 title
        VARCHAR2 email
        VARCHAR2 ip
        CLOB raw_payload
        TIMESTAMP created_at
    }
```

`TIMESTAMP_TZ` denotes Oracle's `TIMESTAMP WITH TIME ZONE` in this diagram. Only the sessions-to-users relationship shown above is enforced by a foreign key. `security_events.user_id` is optional and unconstrained. Alerts and user-visible histories use email attribution; no event-to-alert foreign key or incident association table exists.

Indexes cover event creation time and user ID, alert creation time, session user ID, and session expiry. Primary keys and email uniqueness also have indexes. Application ID, IP, event type, and severity query indexes are not implemented.

### Structured log example

This synthetic successful-login record uses the same event UUID as its Oracle row when persistence succeeds.

```json
{
  "level": 30,
  "time": "2026-01-01T00:00:00.000Z",
  "service": "sentinel-auth",
  "kind": "security",
  "sentinel": true,
  "event_id": "00000000-0000-4000-8000-000000000001",
  "evt": { "name": "authentication.login", "outcome": "success" },
  "usr": { "id": "00000000-0000-4000-8000-000000000002", "email": "user@example.invalid" },
  "network": { "client": { "ip": "192.0.2.10" } },
  "http": { "useragent": "example-client/1.0" },
  "msg": "auth login success"
}
```

Recorded actions include registration, login, logout, lockout, session expiration, invalid token, unauthorized access, rate-limit violation, and privilege violation. The privilege-violation helper exists, but no administrator mutation endpoint uses it yet. Outcomes are `success`, `failure`, or `blocked`.

The contract does not yet include application ID, request ID, session ID, schema version, or a general contextual metadata object. Authenticated external ingestion and application attribution remain multi-application design work.

## Setup

### Prerequisites

Run these commands in **Bash on the Linux deployment host**, not Windows PowerShell. They assume a new checkout, Docker access through `sudo`, Git, OpenSSL, and ARM64 Linux. Container builds supply Node.js; source builds outside Docker require Node.js 22.

Use a recent Compose plugin supporting [`include`](https://docs.docker.com/compose/how-tos/multiple-compose-files/include/). The Oracle service explicitly selects `linux/arm64` and a pinned ARM64 image; this is not a portable AMD64 quickstart.

The validation host class has 1 CPU, 8 GiB RAM, approximately 45 GiB disk, and swap. Check available resources alongside existing workloads before starting Oracle. A domain, Datadog account, and Wazuh installation are not prerequisites for the private API setup.

### 1. Clone and prepare secrets

```bash
git clone https://github.com/davidrencse/authentication-security-monitoring.git
cd authentication-security-monitoring
bash scripts/prepare-oracle.sh
bash scripts/prepare-api.sh
sudo docker compose config --quiet
```

The scripts generate missing credentials and validate configuration without starting containers. Existing credentials in the expected format are preserved. `.secrets/` has a private parent directory; files permit the containers' non-root users to read their mounts. Values are not committed or baked into images.

Compose mounts secrets under `/run/secrets/`. This is file-based injection, not an external secret manager or encryption-at-rest service. See [Docker secret handling](https://docs.docker.com/compose/how-tos/use-secrets/).

### 2. Start Oracle only

```bash
sudo docker compose -f compose.oracle.yml up -d --wait --wait-timeout 900 oracle-db
sudo docker compose -f compose.oracle.yml ps
```

Wait for the database to become healthy. Initial startup can take several minutes.

### 3. Initialize an empty application schema

There is no automatic migration runner or schema initialization mount. Apply the baseline and session table explicitly. **The following is for an empty application schema only.** Its guard refuses existing tables; it is not an upgrade procedure.

```bash
sudo docker compose -f compose.oracle.yml cp api/sql/01_schema.sql oracle-db:/tmp/sentinel-baseline.sql
sudo docker compose -f compose.oracle.yml cp api/sql/03_sessions.sql oracle-db:/tmp/sentinel-sessions.sql

sudo docker compose -f compose.oracle.yml exec -T oracle-db bash <<'BASH'
set -euo pipefail
sed '/^[[:space:]]*ALTER SESSION SET /d' /tmp/sentinel-baseline.sql > /tmp/sentinel-baseline-app.sql
app_password="$(cat /run/secrets/oracle_app_password)"
sqlplus -L -s /nolog <<SQL
WHENEVER OSERROR EXIT FAILURE ROLLBACK
WHENEVER SQLERROR EXIT FAILURE ROLLBACK
SET ECHO OFF VERIFY OFF
CONNECT sentinel/"${app_password}"@//localhost:1521/FREEPDB1
DECLARE
  existing_tables NUMBER;
BEGIN
  SELECT COUNT(*) INTO existing_tables FROM user_tables;
  IF existing_tables > 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'Schema is not empty; initialization stopped.');
  END IF;
END;
/
@/tmp/sentinel-baseline-app.sql
@/tmp/sentinel-sessions.sql
SELECT table_name FROM user_tables ORDER BY table_name;
EXIT
SQL
BASH
```

Expected tables: `ALERTS`, `SECURITY_EVENTS`, `SESSIONS`, and `USERS`. The baseline's session-switching statements are removed because the connection already targets the application schema in `FREEPDB1`.

Oracle DDL commits independently. If initialization fails partway through, stop and inspect rather than dropping tables or rerunning everything. `02_repair_alerts.sql` is a historical repair for one partial schema, not the next migration; its helper also references a local test fixture intentionally absent from this repository.

### 4. Build and start the API

```bash
bash scripts/compose.sh build api
bash scripts/compose.sh up -d --no-deps --no-build --wait --wait-timeout 180 api
curl --fail --silent --show-error http://127.0.0.1:3001/api/ready
sudo docker compose ps
```

Expected response:

```json
{"ok":true,"database":"connected"}
```

Readiness checks connectivity, not the existence of every application table. The preceding schema check is required. The default stack has no public web listener. Production cookies require HTTPS; browser mutation requests require an allowed origin.

### 5. Enable log rotation

On a systemd host with `logrotate` installed:

```bash
bash scripts/install-log-rotation.sh
sudo systemctl status authentication-security-log-rotation.timer --no-pager
```

The installer validates the expected Docker volume location before installing project-specific configuration and units. It does not modify unrelated application services.

### Optional: private HTTPS without a purchased domain

This option requires an existing Tailscale installation with HTTPS certificates enabled and a client on the same tailnet. It does not enable Funnel or publish an internet-facing listener. Tailscale supplies the hostname and publicly trusted certificate; tailnet policy still controls network access, and application sessions control account access.

```bash
bash scripts/prepare-private-https.sh
bash scripts/compose.sh build web
bash scripts/compose.sh up -d --no-deps --no-build --wait --wait-timeout 180 api
bash scripts/compose.sh up -d --no-deps --no-build --wait --wait-timeout 90 web
bash scripts/install-tls-renewal.sh
source .secrets/ingress.env
printf 'https://%s:10000\n' "$SENTINEL_TLS_HOST"
```

Open the printed URL from a tailnet-connected client. The host binds port 10000 only on its Tailscale IPv4 address. Oracle remains unexposed and the API remains on host loopback. The dedicated ingress subnet is `172.30.90.0/29`; preparation stops on a detected Docker network or host-route conflict rather than replacing another network.

Preparation generates private deployment values in `.secrets/ingress.env`, validates the certificate chain and matching key, and configures the exact browser origin. TLS material is outside the image and excluded from Git. Its readable container mount is protected by the host's private `.secrets` parent directory. The renewal timer runs as the checkout owner, refreshes certificate files daily, and gracefully reloads Nginx after configuration validation. That account needs noninteractive sudo authorization for the scripts' privileged operations; the installer does not grant sudo permissions. Monitor its service result; this does not yet send operational failure alerts.

**After enabling this option, use `bash scripts/compose.sh` for stack operations.** The wrapper includes the HTTPS override whenever its private environment file exists. Running the default Compose model alone to recreate the API would remove its ingress settings. The web health check verifies the TLS certificate chain and hostname, then requests API readiness through Nginx. The API's separate health check tests database connectivity.

Nginx configuration and certificate directories are mounted read-only so atomic file replacements remain visible inside the container. Validate configuration before reloading it. Certificate refresh uses hostname-enforcing chain verification and rejects a mismatch before replacing active certificate files.

## Configuration and security controls

### Runtime configuration

Compose sets the production environment and secret-file paths explicitly. Exporting a variable on the host does not pass it into the container unless Compose references it. Use a reviewed override for deployment-specific settings.

| Variable | Meaning | Default or deployed setting |
| --- | --- | --- |
| `NODE_ENV` | Production origin policy and secure cookies | `production` in Compose |
| `PORT` | API container listener | `3000` |
| `ORACLE_USER` | Application schema | `sentinel` |
| `ORACLE_CONNECT_STRING` | Database service | `oracle-db:1521/FREEPDB1` |
| `ORACLE_PASSWORD_FILE` | Application database credential | `/run/secrets/oracle_app_password` |
| `JWT_SECRET_FILE` | Session signing key | `/run/secrets/jwt_secret` |
| `DATADOG_WEBHOOK_SECRET_FILE` | Datadog credential | `/run/secrets/datadog_webhook_secret` |
| `WAZUH_WEBHOOK_SECRET_FILE` | Wazuh credential | `/run/secrets/wazuh_webhook_secret` |
| `ALLOWED_ORIGINS` | Comma-separated exact browser origins | Empty; mutation requests carrying an Origin header are rejected |
| `TRUST_PROXY` | Explicit trusted proxy IPs/CIDRs or supported named ranges | `false`; forwarded client IPs ignored |
| `SECURITY_LOG_FILE` | JSON log file | `/var/log/sentinel/auth.log` |

Secret variables support the corresponding direct value without `_FILE`, but setting both forms is rejected. The supplied deployment uses file mounts. JWT and provider credentials require at least 32 characters; preparation generates independent random values. The legacy shared `WEBHOOK_SECRET` is not accepted.

For browser ingress, allow the exact HTTPS origin without a path or trailing slash. Trust only controlled proxies and prevent direct bypass. This allowlist is not CORS configuration and does not authenticate requests without an Origin header.

### Authentication policy

| Control | Current behavior |
| --- | --- |
| Password storage | bcrypt, cost factor 12; no plaintext password persistence |
| Validation | Strict object shape; valid email normalized to lowercase |
| Password boundaries | At least 10 Unicode code points, at most 72 UTF-8 bytes, valid UTF-8 round-trip |
| Session token | HS256, explicit issuer/audience, user/session UUIDs, 8-hour lifetime |
| Cookie | `HttpOnly`, `SameSite=Strict`, path `/`; `Secure` in production |
| Revocation | Persisted `revoked_at`; token replay after logout rejected |
| Registration role | Always `user`; no caller-controlled promotion |
| Lockout | Fifth failed password check triggers a 15-minute lockout; subsequent attempts blocked |
| Rate limit | 30 combined registration/login requests per source IP per 15 minutes, held in process memory |
| Database access | Bound parameters, bounded connection pool, per-call timeout |

Rate limits reset on restart. Lockout and duplicate-registration responses reveal account state; the API does not claim complete account-enumeration resistance. These controls do not replace MFA or an identity lifecycle design.

### Logging and container controls

Passwords, session tokens, cookie headers, and arbitrary request bodies are not deliberately logged. Credential-like text is redacted, control characters are removed, user-agent storage is bounded to 512 UTF-8 bytes, and alert titles to 400 bytes. Logs still contain personal data such as account email and source IP; access and retention need operational policy.

The API runs as a non-root user with a read-only root filesystem, dropped capabilities, `no-new-privileges`, bounded temporary storage, and memory/CPU limits. Runtime secrets and logs remain outside the image. The optional HTTPS frontend uses unprivileged Nginx, TLS 1.2/1.3, restricted TLS 1.2 ciphers, and a content security policy. Public ingress, database transport encryption, storage encryption policy, and managed application-secret rotation are not configured by this repository.

## API reference

Paths are relative to the API. Account authentication uses the session cookie; webhooks use `X-Sentinel-Secret` with the corresponding provider credential.

| Method | Path | Access | Result |
| --- | --- | --- | --- |
| `GET` | `/api/health` | None | Process liveness; no database query |
| `GET` | `/api/ready` | None | Database connectivity; `503` when unavailable |
| `POST` | `/api/auth/register` | Public, rate limited | Regular user and session; `201` |
| `POST` | `/api/auth/login` | Public, rate limited | Account and session; `200` |
| `POST` | `/api/auth/logout` | Active session | Revoke current session; `204` |
| `GET` | `/api/auth/me` | Active session | Current account ID, email, role |
| `GET` | `/api/monitor/events` | Active session | Latest 100 visible events |
| `GET` | `/api/monitor/alerts` | Active session | Latest 100 visible alerts |
| `GET` | `/api/monitor/stats` | Active session | Successful logins, failed/blocked activity, alerts over 24 hours |
| `GET` | `/api/monitor/stream` | Active session | SSE messages named `event` and `alert` |
| `POST` | `/api/webhooks/datadog` | Datadog credential | Persist alert; `202` with internal ID |
| `POST` | `/api/webhooks/wazuh` | Wazuh credential | Persist alert; `202` with internal ID |

Registration and login accept an object containing `email` and `password`. Invalid credentials return `401`, an already locked account returns `423`, duplicate registration returns `409`, and the rate limit returns `429`. Global JSON bodies are limited to 256 KiB; authenticated webhook JSON bodies to 64 KiB. Compressed JSON bodies are not accepted.

Regular users see records matching their normalized email; administrators see all records. There is no default administrator or administrator creation endpoint. Histories have a fixed 100-row cap rather than pagination or search.

### Alert payloads and normalization

Minimal Datadog-compatible input:

```json
{
  "id": "example-delivery-001",
  "monitor_id": "example-monitor",
  "title": "Repeated authentication failures",
  "priority": "P2",
  "email": "user@example.invalid",
  "ip": "192.0.2.10"
}
```

Minimal Wazuh-compatible input:

```json
{
  "id": "example-delivery-002",
  "rule": { "id": "100103", "level": 10, "description": "Possible brute-force activity" },
  "data": { "usr": { "email": "user@example.invalid" }, "srcip": "192.0.2.10" }
}
```

These are synthetic contract examples, not captured deliveries. Optional email and IP must be valid when present; unresolved provider template expressions are rejected.

| Provider | Severity conversion |
| --- | --- |
| Datadog | `P1` → critical, `P2` → high, `P3` → medium, `P4` → low, `P5` → informational; canonical severity names accepted; `info` → informational |
| Wazuh | Levels 0–2 → informational, 3–6 → low, 7–9 → medium, 10–11 → high, 12–16 → critical |

Datadog defaults to medium when neither severity nor priority is supplied; explicit severity takes precedence. Despite its historical name, `raw_payload` stores only selected delivery/monitor/rule identifiers and Wazuh rule level, not the complete submitted payload.

### SSE semantics

The stream sends a five-second reconnect suggestion and rechecks persisted session validity/current role on a 25-second heartbeat. Token expiry closes the stream; logout closes matching streams immediately in the API process. Other database revocations or role changes take effect on the next heartbeat, subject to database response time.

Publication filters by subscriber role and email. Slow or disconnected clients are removed during publication. There are no SSE event IDs, `Last-Event-ID` replay, durable subscriptions, or atomic snapshot-to-stream handoff. A client can miss activity during connection setup or disconnection; historical endpoints reconcile only their capped recent results.

## Detection integration templates

The repository supplies a [Datadog payload](datadog/webhook-payload.json), [Wazuh configuration snippets](wazuh/ossec-snippets.xml), [custom rules](wazuh/rules/sentinel_rules.xml), and a [forwarding script](wazuh/integrations/custom-sentinel).

Wazuh rules cover successful/failed logins, repeated failures grouped by IP, failures involving different accounts, and lockouts. Rule IDs 100100–100105 must be checked for collisions before installation. MITRE ATT&CK mappings to T1110 and T1110.004 describe detection intent, not validated attack attribution.

Before enabling an integration:

1. Establish a TLS-protected route reachable by the provider and configure its dedicated credential.
2. Collect from the actual Docker log volume or a reviewed host mount; the API container path is not automatically a host path.
3. Resolve provider fields to the accepted schema, especially optional email/IP attribution.
4. Verify decoding, grouping, time-window behavior, and positive/negative cases. Wazuh provides a documented [`wazuh-logtest` workflow](https://documentation.wazuh.com/current/user-manual/ruleset/testing.html).
5. Exercise the complete return path and measure latency, retries, and repeated deliveries before enabling production notifications.

Neither agent nor a Wazuh central stack is included in default Compose. The Datadog payload does not provision monitors or Cloud SIEM rules. The forwarding script performs one HTTP attempt with a timeout and has no persistent queue. Live detection latency and coverage have not been measured.

## Operations

### Health and resources

```bash
bash scripts/compose.sh config --quiet
bash scripts/compose.sh ps
curl --fail --silent --show-error http://127.0.0.1:3001/api/ready
bash scripts/compose.sh logs --tail 100 api
sudo docker stats --no-stream
```

Treat logs as restricted operational data. Do not print secret files or publish fully expanded configuration in issues.

| Service | CPU ceiling | Memory ceiling | Host port |
| --- | --- | --- | --- |
| API | 0.25 CPU | 512 MiB; Node heap capped at 320 MiB | `127.0.0.1:3001` |
| Oracle | 0.50 CPU | 3 GiB; shared-memory setting 1 GiB | None |
| Web | 0.10 CPU when HTTPS is enabled | 128 MiB | Tailscale IPv4 only, port 10000; absent by default |

These are ceilings, not reservations or throughput guarantees. A previous idle observation was approximately 48 MiB for the API and 2.12 GiB for Oracle, not a load-test result. Leave capacity for the host, builds, and unrelated workloads.

The Oracle pool maintains two to four connections, queues at most 32 requests, and uses a 15-second queue timeout and five-second per-call timeout. These bounds are not an end-to-end request deadline. See [`db.ts`](api/src/db.ts) and [node-oracledb connection handling](https://node-oracledb.readthedocs.io/en/v6.10.0/user_guide/connection_handling.html) before changing them.

### Persistence, rotation, and updates

`oracle-data` holds database files; `security-logs` holds JSON logs. Volumes surviving container replacement are not backups. Database retention, encrypted off-host backup, restore validation, and recovery objectives are not configured.

Docker's `local` driver limits each container's stdout/stderr logs to three 10 MiB files. The project logrotate timer checks every five minutes, rotates the security log daily or above 10 MiB, retains seven archives, and signals the API to reopen its log. Size can exceed the threshold between checks. This is separate from Oracle retention.

To update only the API after reviewing a change:

```bash
bash scripts/compose.sh build api
bash scripts/compose.sh up -d --no-deps --no-build --wait --wait-timeout 180 api
curl --fail --silent --show-error http://127.0.0.1:3001/api/ready
```

Do not use `docker compose down --volumes` where data must be retained. Restoring older application code does not roll back schema changes; preserve data and review compatibility first. Rotation of secrets is manual: coordinate provider changes, recreate the API to load new values, and verify delivery. Changing the signing key invalidates existing JWTs.

### Failure behavior

| Condition | Current result | Implication |
| --- | --- | --- |
| Database unavailable at startup | API exits | Restart policy retries; inspect connectivity/readiness |
| Database unavailable during probe | Readiness returns `503` | Liveness alone is insufficient |
| Database unavailable during session lookup | Protected request returns `503` | Authentication fails closed |
| Event insert fails | Sanitized error logged; live event can publish | Historical event loss is possible; no durable retry |
| Alert insert fails | Generic error; no alert publication | Provider retry required; duplicate suppression absent |
| API restarts | Streams disconnect; process rate limits reset | Stored sessions remain subject to expiry/revocation; missed live messages are not replayed |
| Browser reconnects | New authorized stream | Refresh recent history to reconcile within its row cap |

### Troubleshooting

| Symptom | Check |
| --- | --- |
| Host port 3001 unreachable | Confirm merged API configuration, application bridge, and loopback mapping. Direct access from another host is intentionally unavailable. |
| Ready API but authentication queries fail | Readiness checks connectivity only. Verify all four tables and schema grants. |
| Browser POST returns `403` | Pass the exact scheme/host/port through the container's `ALLOWED_ORIGINS`. |
| Browser does not retain a session | Check HTTPS, secure cookies, same-origin routing, and proxy behavior. |
| Client IPs identify the proxy | Review precise proxy trust and direct-bypass restrictions. |
| Wazuh cannot read logs | Check host/container path mapping and least-privilege read access. |
| Webhook returns `400` or `401` | Check provider credential, payload schema, attribution values, and 64 KiB limit without logging secrets. |
| SSE is delayed | Check ingress buffering/timeouts, database availability, and delivery limitations. |
| Manual certificate renewal reports a lock-file permission error | Rerun `bash scripts/install-tls-renewal.sh` to align existing lock ownership with the checkout owner. Do not delete an active lock file. |

## Development and validation

Build packages from the repository root:

```bash
npm --prefix api ci
npm --prefix api run build
npm --prefix web ci
npm --prefix web run build
npm --prefix api audit --omit=dev
npm --prefix web audit
```

There is no root npm workspace or committed CI/test runner. API development requires the documented environment and an initialized, reachable Oracle schema. The application does not automatically load `.env`. Vite's proxy targets `localhost:3000`; deliberately adjust development configuration when using the Compose API on host port 3001. Do not use the development server as production ingress.

Validation recorded on 6 December 2026:

| Check | Recorded result | Scope |
| --- | --- | --- |
| API/frontend builds | Passed | TypeScript compilation and production bundle |
| Focused backend checks | 9 passed | Async error handling and secret configuration |
| Property-based checks | 5,000 generated cases passed | Credential boundaries and session tokens |
| HTTP fuzz cases | 70 passed | Malformed JSON, invalid JWTs, unauthorized routes, oversized body |
| Authentication security | 10 passed | Lockout/concurrent attempts, limits, session expiry/replay, logout stream closure, role injection |
| Sanitation | 8 passed | Metadata bounds/redaction, forwarded IP, origins, provider credentials, validation, normalization |
| ARM64 web image | Build and Nginx configuration check passed | Image/config validation; browser validation listed separately |
| Log rotation | Passed without API restart | File reopened; readiness remained healthy |
| Private HTTPS integration | 8 browser checks passed | Trusted certificate, secure cookies, origin policy, actual client IP, spoof resistance, SSE heartbeat/delivery, isolation, logout/replay |
| Dependency audits | Zero reported findings in checked scopes | Point-in-time npm advisories; not container or host scanning |

Targeted checks, fuzz harnesses, generated results, and synthetic-account tooling are local and are not shipped in this repository. These results are not reproducible as a test suite from a fresh clone. They do not establish sustained throughput, outage recovery, detection latency, zero event loss, accessibility compliance, or production readiness.

## Release checklist

- [x] Validate private HTTPS ingress, browser origins, proxy trust, secure cookies, and SSE together.
- [ ] Choose and validate public ingress when internet-facing access or external provider delivery is required.
- [ ] Implement durable event buffering, retry/backoff, idempotency, and outage recovery testing.
- [ ] Validate Datadog/Wazuh collection, rules, authenticated delivery, and false-positive handling end to end.
- [ ] Add delivery deduplication, cross-engine correlation, incidents, lifecycle transitions, and administrator audit history.
- [ ] Complete investigation views, search/filtering, pagination, activity charts, and integration health reporting.
- [ ] Establish repeatable schema migrations, backup/restore, retention, and least-privilege grant review.
- [ ] Define administrator provisioning and account lifecycle controls; review enumeration and abuse limits before public registration.
- [ ] Add reproducible automated checks and CI, including container/host and secret scanning.
- [ ] Measure ingestion/detection/delivery latency, CPU, memory, queue behavior, and event loss under controlled load and failure injection.
- [ ] Review synthetic test data; establish operational alerting and recovery objectives before release.
- [ ] Add application identity, scoped ingestion credentials, event versioning, and application isolation after the single-application pipeline is reliable.

Additional deployment notes are in [`deployment/production-status.html`](deployment/production-status.html). Source and Compose configuration define current behavior; integration templates require environment-specific review before use.
