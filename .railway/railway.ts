// Steady production on Railway: sso, Focus, PowerSync, the Assistant and their PostgreSQL.
// .github/workflows/railway.yml posts the plan on a pull request and applies it on merge.
// Public domains and the secrets under preserve() are set by hand in the dashboard.
// Why Railway and a self-run PostgreSQL: docs/adr/0014-railway-with-own-postgres.md.
import { defineRailway, github, preserve, project, service, volume } from "railway/iac";

const REPO = "aokzhl/steady";
const BRANCH = "main";
// Amsterdam. Railway stores the volume under the newer region name and the services under the
// older one. Renaming the service region may move the PostgreSQL volume with downtime, so both
// names match the live project until that move is planned on purpose.
const REGION = "europe-west4";
const VOLUME_REGION = "europe-west4-drams3a";

// Passwords go into connection URLs, so they use URL-safe characters only.
const password = {
  generator: '${{secret(32, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}}',
};

const fromRepo = (rootDirectory: string) => github(REPO, { branch: BRANCH, rootDirectory });

// Caps per container, so a leak in one service cannot run up the bill. Set several times
// above the expected use; a service that reaches its memory cap is restarted.
const limits = (memoryMB: number, cpu = 1) => ({
  limitOverride: { containers: { cpu, memoryBytes: memoryMB * 1024 * 1024 } },
});

// Railway builds the Dockerfile it finds in the root directory and, on a push to main, rebuilds a
// service only when its own folder changed. The builder is not set here: Railway does not store
// it, so every apply would see a change and restart all services, PostgreSQL included.
const onlyWhenChanged = (folder: string) => ({
  watchPatterns: [`/${folder}/**`],
});

export default defineRailway(() => {
  const postgresData = volume("postgres-data", {
    region: VOLUME_REGION,
    // The Hobby plan maximum, which Railway set when it created the volume.
    sizeMB: 5000,
  });

  // Roles and databases are created only on an empty volume, those of the Assistant by hand even then:
  // docs/assistant-production.md. After restoring a dump, redeploy powersync and check in its logs that
  // replication resumed.
  const postgres = service("postgres", {
    source: fromRepo("infra/postgres"),
    build: onlyWhenChanged("infra/postgres"),
    replicas: { [REGION]: 1 },
    deploy: limits(1024),
    // Nothing backs the volume up: the Hobby plan has no volume backups. Until the plan is Pro a dump
    // by hand stands in for them, before every change that can harm the data: docs/adr/0014. Do not set
    // backupSchedules here: Railway did not keep them, and every apply would restart PostgreSQL.
    volumeMounts: {
      "/var/lib/postgresql/data": postgresData,
    },
    env: {
      // The volume root holds lost+found, which initdb refuses, so data lives one level down.
      PGDATA: "/var/lib/postgresql/data/pgdata",
      POSTGRES_PASSWORD: password,
      SSO_DB_PASSWORD: password,
      FOCUS_DB_PASSWORD: password,
      POWERSYNC_DB_PASSWORD: password,
    },
  });

  const database = (role: string, name: string, driver = "postgresql+psycopg") =>
    `${driver}://${role}:\${{postgres.${role.toUpperCase()}_DB_PASSWORD}}@\${{postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/${name}`;

  // People sign up in the app. An account without a letter is made from a `railway ssh -s sso` session:
  //   cd /app && PYTHONPATH=src /opt/venv/bin/python -m sso.accounts <email>
  // The SSH shell does not inherit the image PATH and locale, hence the full Python path;
  // run `export LANG=C.UTF-8` first so that a corrected typo leaves no stray bytes.
  const sso = service("sso", {
    source: fromRepo("backend/services/sso"),
    build: onlyWhenChanged("backend/services/sso"),
    replicas: { [REGION]: 1 },
    deploy: limits(512),
    preDeploy: "alembic upgrade head",
    healthcheck: "/health/ready",
    env: {
      PORT: "8000",
      SSO_DATABASE_URL: database("sso", "sso"),
      // Written out and not taken from RAILWAY_PUBLIC_DOMAIN, which a new domain in the dashboard changes: sso
      // then named itself differently from what Focus and the Assistant expect, and nobody could sign in.
      // Changing it restarts all three, and Google needs the new callback address first.
      SSO_ISSUER: "https://sso-production-e34d29db.up.railway.app",
      // RSA private key in PEM, set once in the dashboard as a sealed variable. Replacing it
      // keeps users signed in: refresh tokens live in the sso database, not in the key.
      SSO_SIGNING_KEY: preserve(),
      // The OAuth client of Google for production, set in the dashboard (#403). Without them sign-in through
      // Google answers 503.
      SSO_GOOGLE_CLIENT_ID: preserve(),
      SSO_GOOGLE_CLIENT_SECRET: preserve(),
      // Letters go through Resend from mail.steadyamal.com; the key and the sender are set in the dashboard (#191).
      SSO_MAIL_TRANSPORT: "resend",
      SSO_MAIL_FROM: preserve(),
      SSO_RESEND_API_KEY: preserve(),
      // Time to send the letters of requests that are answered already.
      RAILWAY_DEPLOYMENT_DRAINING_SECONDS: "25",
    },
  });

  const focus = service("focus", {
    source: fromRepo("backend/services/focus"),
    build: onlyWhenChanged("backend/services/focus"),
    replicas: { [REGION]: 1 },
    deploy: limits(512),
    preDeploy: "alembic upgrade head",
    healthcheck: "/health/ready",
    env: {
      PORT: "8000",
      FOCUS_DATABASE_URL: database("focus", "focus"),
      FOCUS_ISSUER: "${{sso.SSO_ISSUER}}",
      FOCUS_JWKS_URL: "${{sso.SSO_ISSUER}}/.well-known/jwks.json",
      // Port 8001 of the Assistant is only for Focus and has no public domain. Without the Assistant, or with
      // a wrong address or secret, Focus keeps the texts and works as before.
      FOCUS_ASSISTANT_URL: "http://${{assistant.RAILWAY_PRIVATE_DOMAIN}}:8001",
      FOCUS_ASSISTANT_SECRET: preserve(),
    },
  });

  // Its role, database and extension are made by hand before the first deployment, and its public domain leads to
  // port 8000: docs/assistant-production.md, also for turning it off and for the beta.
  const assistant = service("assistant", {
    source: fromRepo("backend/services/assistant"),
    build: onlyWhenChanged("backend/services/assistant"),
    replicas: { [REGION]: 1 },
    deploy: {
      // About 150 MB in use.
      ...limits(512),
      // Railway kills at once by default. This lets it close the replies it writes and store what they have cost.
      drainingSeconds: 20,
    },
    preDeploy: "alembic upgrade head",
    healthcheck: "/health/ready",
    env: {
      PORT: "8000",
      // Here and not in postgres, like the others: a new variable there restarts the database of all services.
      ASSISTANT_DB_PASSWORD: preserve(),
      ASSISTANT_DATABASE_URL:
        "postgresql+psycopg://assistant:${{ASSISTANT_DB_PASSWORD}}@${{postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/assistant",
      ASSISTANT_ISSUER: "${{sso.SSO_ISSUER}}",
      ASSISTANT_JWKS_URL: "${{sso.SSO_ISSUER}}/.well-known/jwks.json",
      ASSISTANT_OPENROUTER_API_KEY: preserve(),
      ASSISTANT_INTERNAL_SECRET: preserve(),
      // The models of the comparison in docs/assistant.md. Their providers are the defaults of the service.
      ASSISTANT_CHAT_MODEL: "mistralai/mistral-5-flash",
      ASSISTANT_FALLBACK_MODEL: "deepseek/deepseek-v4.1-flash-1214",
    },
  });

  const powersync = service("powersync", {
    source: fromRepo("infra/powersync"),
    build: onlyWhenChanged("infra/powersync"),
    replicas: { [REGION]: 1 },
    deploy: limits(1024),
    healthcheck: "/probes/readiness",
    env: {
      PORT: "8080",
      PS_FOCUS_DATABASE_URL: database("powersync", "focus", "postgresql"),
      PS_STORAGE_DATABASE_URL: database("powersync", "powersync_storage", "postgresql"),
      // Inside the project PowerSync reaches sso over the private network.
      PS_SSO_JWKS_URL: "http://${{sso.RAILWAY_PRIVATE_DOMAIN}}:8000/.well-known/jwks.json",
    },
  });

  return project("steady", { resources: [postgresData, postgres, sso, focus, powersync, assistant] });
});
