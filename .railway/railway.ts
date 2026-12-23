// Steady production on Railway: sso, Focus, PowerSync and their PostgreSQL.
// .github/workflows/railway.yml posts the plan on a pull request and applies it on merge.
// Public domains and SSO_SIGNING_KEY are set once in the dashboard: neither belongs in this file.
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

  // Roles and databases are created only on an empty volume. After restoring a backup,
  // redeploy powersync and check in its logs that replication resumed.
  const postgres = service("postgres", {
    source: fromRepo("infra/postgres"),
    build: onlyWhenChanged("infra/postgres"),
    replicas: { [REGION]: 1 },
    deploy: limits(1024),
    // Backups are scheduled in the dashboard (postgres → Backups → Daily). Railway does not keep
    // a schedule set from this file, and the change would restart PostgreSQL on every apply.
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

  // Sign-up needs mail, which is off here until #191 (docs/https-and-builds.md). Until then create
  // a confirmed account from a `railway ssh -s sso` session:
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
      // The Railway domain is generated in the dashboard.
      SSO_ISSUER: "https://${{sso.RAILWAY_PUBLIC_DOMAIN}}",
      // RSA private key in PEM, set once in the dashboard as a sealed variable. Replacing it
      // keeps users signed in: refresh tokens live in the sso database, not in the key.
      SSO_SIGNING_KEY: preserve(),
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

  return project("steady", { resources: [postgresData, postgres, sso, focus, powersync] });
});
