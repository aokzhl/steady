FROM pgvector/pgvector:0.8.7-pg17-bookworm@sha256:b513c48566e4777cd3370451400000c78eda6a08131d68f4c31d4a76f27bd8fd AS pgvector

# The PostgreSQL of Compose, the stand and the tests of the Assistant.
# The volume of production is opened by whatever this builds. Another Debian release brings another glibc,
# which orders text differently and breaks the text indexes without an error.
FROM postgres:17.12-bookworm AS server

# Only the files of the extension: its image is made of the same PostgreSQL and Debian. After a new version here
# each database also needs `ALTER EXTENSION vector UPDATE`.
COPY --from=pgvector /usr/lib/postgresql/17/lib/vector.so /usr/lib/postgresql/17/lib/
COPY --from=pgvector /usr/share/postgresql/17/extension/vector* /usr/share/postgresql/17/extension/

# Railway runs PostgreSQL from this image.
FROM server

COPY provision-services.sql /steady/provision-services.sql
COPY railway-provision.sh /docker-entrypoint-initdb.d/10-steady.sh

# PowerSync reads Focus changes through logical replication. The WAL cap keeps an
# abandoned replication slot from filling the volume; PowerSync then replicates again.
CMD ["postgres", "-c", "wal_level=logical", "-c", "max_slot_wal_keep_size=1GB"]
