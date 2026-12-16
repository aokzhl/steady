# Railway runs PowerSync from this image. Compose mounts the same service.yaml instead.
FROM journeyapps/powersync-service:1.29.1

COPY service.yaml /config/service.yaml
ENV POWERSYNC_CONFIG_PATH=/config/service.yaml

CMD ["start", "-r", "unified"]
