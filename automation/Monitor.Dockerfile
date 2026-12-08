FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
RUN pip install --no-cache-dir mcp==1.30.0 discord.py==2.7.1 \
    && mkdir /state \
    && chown 10001:10001 /state
COPY bin/aws_daily_review.py bin/aws_reading_watch.py bin/aws_monitor_store.py bin/aws_monitor_mcp.py bin/aws_review_discord.py /app/bin/
COPY automation/inbox.html /app/automation/
USER 10001:10001
CMD ["python", "bin/aws_monitor_mcp.py"]
