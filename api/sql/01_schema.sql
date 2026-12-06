-- Runs as APP_USER inside FREEPDB1 when using gvenzl/oracle-free.
-- For an existing DB, run this manually as your app schema user.
ALTER SESSION SET CONTAINER = FREEPDB1;
ALTER SESSION SET CURRENT_SCHEMA = SENTINEL;

CREATE TABLE users (
  id            VARCHAR2(36)  PRIMARY KEY,
  email         VARCHAR2(320) NOT NULL UNIQUE,
  password_hash VARCHAR2(100) NOT NULL,
  role          VARCHAR2(20)  DEFAULT 'user' NOT NULL,
  failed_count  NUMBER(5)     DEFAULT 0 NOT NULL,
  locked_until  TIMESTAMP,
  created_at    TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL
);

CREATE TABLE security_events (
  id         VARCHAR2(36)  PRIMARY KEY,
  user_id    VARCHAR2(36),
  email      VARCHAR2(320),
  action     VARCHAR2(40)  NOT NULL,
  outcome    VARCHAR2(20)  NOT NULL,
  ip         VARCHAR2(64),
  user_agent VARCHAR2(512),
  created_at TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL
);
CREATE INDEX ix_events_created ON security_events (created_at);
CREATE INDEX ix_events_user ON security_events (user_id);

CREATE TABLE alerts (
  id         VARCHAR2(36)   PRIMARY KEY,
  source     VARCHAR2(20)   NOT NULL,  -- 'datadog' | 'wazuh'
  severity   VARCHAR2(20)   NOT NULL,
  title      VARCHAR2(400)  NOT NULL,
  email      VARCHAR2(320),
  ip         VARCHAR2(64),
  raw_payload CLOB CHECK (raw_payload IS JSON),
  created_at TIMESTAMP      DEFAULT SYSTIMESTAMP NOT NULL
);
CREATE INDEX ix_alerts_created ON alerts (created_at);
