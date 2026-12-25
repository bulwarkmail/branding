ARG STALWART_IMAGE=stalwartlabs/stalwart:v1.3
FROM ${STALWART_IMAGE}
USER root
COPY stalwart-cli /usr/local/bin/stalwart-cli
COPY plan-bootstrap.ndjson plan-accounts.ndjson.tpl /plans/
COPY entrypoint.sh /usr/local/bin/docs-entrypoint.sh
RUN chmod +x /usr/local/bin/stalwart-cli /usr/local/bin/docs-entrypoint.sh
USER stalwart
ENTRYPOINT ["/usr/local/bin/docs-entrypoint.sh"]
