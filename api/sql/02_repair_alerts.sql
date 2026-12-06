-- Repair the observed partial baseline without recreating existing tables.
WHENEVER OSERROR EXIT FAILURE ROLLBACK
WHENEVER SQLERROR EXIT FAILURE ROLLBACK
SET ECHO OFF VERIFY OFF SERVEROUTPUT ON

DECLARE
  expected_tables NUMBER;
  existing_alerts NUMBER;
BEGIN
  SELECT COUNT(*) INTO expected_tables FROM user_tables
  WHERE table_name IN ('USERS', 'SECURITY_EVENTS');
  SELECT COUNT(*) INTO existing_alerts FROM user_tables WHERE table_name = 'ALERTS';
  IF expected_tables <> 2 OR existing_alerts <> 0 THEN
    RAISE_APPLICATION_ERROR(-20001, 'Unexpected schema state; repair stopped without replacing tables.');
  END IF;
END;
/

CREATE TABLE alerts (
  id          VARCHAR2(36) PRIMARY KEY,
  source      VARCHAR2(20) NOT NULL,
  severity    VARCHAR2(20) NOT NULL,
  title       VARCHAR2(400) NOT NULL,
  email       VARCHAR2(320),
  ip          VARCHAR2(64),
  raw_payload CLOB CHECK (raw_payload IS JSON),
  created_at  TIMESTAMP DEFAULT SYSTIMESTAMP NOT NULL
);
CREATE INDEX ix_alerts_created ON alerts (created_at);

@/tmp/sentinel-alerts-json-test.sql

SELECT table_name FROM user_tables ORDER BY table_name;
SELECT index_name FROM user_indexes ORDER BY index_name;
