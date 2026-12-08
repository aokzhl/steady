-- Credentials for the local Compose network.
CREATE ROLE sso LOGIN PASSWORD 'steady-local-sso';
CREATE DATABASE sso OWNER sso;
REVOKE CONNECT ON DATABASE sso FROM PUBLIC;
