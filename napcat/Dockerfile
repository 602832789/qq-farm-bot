ARG NAPCAT_IMAGE=602832789/napcat-docker:v4.18.38
FROM ${NAPCAT_IMAGE}

COPY napcat/plugins/qq-miniapp-openauth /opt/qq-farm-bot/qq-miniapp-openauth
COPY napcat/docker-entrypoint.sh /usr/local/bin/qq-farm-bot-napcat-entrypoint

RUN sed -i 's/\r$//' /usr/local/bin/qq-farm-bot-napcat-entrypoint \
    && chmod +x /usr/local/bin/qq-farm-bot-napcat-entrypoint

ENTRYPOINT ["/usr/local/bin/qq-farm-bot-napcat-entrypoint"]
