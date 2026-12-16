# Railway runs PostgreSQL from this image. Compose uses the same base image directly.
FROM postgres:17.12-bookworm

COPY provision-services.sql /steady/provision-services.sql
COPY railway-provision.sh /docker-entrypoint-initdb.d/10-steady.sh

# PowerSync reads Focus changes through logical replication. The WAL cap keeps an
# abandoned replication slot from filling the volume; PowerSync then replicates again.
CMD ["postgres", "-c", "wal_level=logical", "-c", "max_slot_wal_keep_size=1GB"]
