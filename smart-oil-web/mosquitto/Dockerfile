FROM eclipse-mosquitto:2

COPY mosquitto.railway.conf /mosquitto/config/mosquitto.conf
COPY entrypoint.sh /entrypoint.sh

RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh

EXPOSE 1883
ENTRYPOINT ["/entrypoint.sh"]